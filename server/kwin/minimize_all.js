// xlab-remote: minimise every normal app window so the Bigscreen home
// screen (your apps) is showing. Works on KWin 6 and 5.
const list = workspace.windowList ? workspace.windowList() : workspace.clientList();
for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (w.normalWindow && !w.minimized && !w.skipTaskbar) {
        w.minimized = true;
    }
}
