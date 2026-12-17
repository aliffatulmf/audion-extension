# Restore domain and exact URL mutes after unmute

An external unmute triggers a check of the affected tab against Mute All Tabs, Incognito Auto-Mute and the compiled domain and exact URL rules. Reuse the domain lookup so subdomains inherit the lock. Leave regex-only matches to normal navigation and policy reconciliation.

Use the event snapshot to skip unrelated tabs. Before writing, the controller reads the current tab and checks the current policy and ownership. Ignore our own mute events to avoid feedback loops. This needs no polling, new permission or stored lock. The browser can briefly unmute before reporting the change.
