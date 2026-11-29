# Native apps
The Installed view lists visible desktop launchers and Flatpak applications. It does not list libraries or every RPM. Native launch uses Gio (python3-gobject). Native removal requires Konsole, sudo and DNF on Fedora.

To enable removal for selected nonessential applications, add an explicit space-separated package allowlist to /opt/xlab-remote/.env, for example:
```
XLAB_REMOVABLE_RPMS="vlc"
```
Only add packages you have reviewed. Restart the user backend. Removal opens a local Konsole DNF transaction; authenticate if prompted and inspect the full transaction before approving. Cancel if any essential package would be removed. Refresh Installed after completion. Do not grant passwordless sudo for this feature.

# Testing
Use a separate checkout of the feature branch for npm install, npm run lint, npm run build and python3 -m compileall -q server. Do not switch the production checkout until ready. Disable automatic updates before a live branch trial. Test Flatpak launch/removal, native launch, rejected non-allowlisted removal, and local cancellation of an allowlisted removal. Test the existing login helper after reboot. Follow wake-on-lan.md for the LXC and VPS. Verify authentication, offline frontend and actual wake from shutdown before merging.
