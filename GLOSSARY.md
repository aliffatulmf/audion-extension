# Audion

Audion applies locally configured audio rules to browser tabs in regular and authorized private windows.

## Language

**Rule text**: The authored text containing rules, comments, blank lines, and formatting.

**Conflicting draft**: A locally saved edit that overlaps another change to the **Rule text** and awaits review before it can become active.

**Domain rule**: A rule for a domain and its subdomains. An IP address matches itself.

**Exact URL rule**: A rule for one normalized web address, including its path, query, and fragment. A scheme-less rule covers the corresponding HTTP and HTTPS addresses.

**Regex rule**: A JavaScript regular expression matched against the complete serialized tab URL.

**Exclusion rule**: A rule that prevents muting for a domain and its subdomains, or for one exact URL. It outranks every other mute source.

**Excluded tab**: A tab whose URL satisfies an **Exclusion rule**. Audion never mutes it.

**Rule membership**: The presence of a corresponding **Domain rule**, **Exact URL rule**, or exclusion in the **Rule text**.

**Editor session**: One popup's continuous claim on the **Rule text** it is editing. It ends when the popup closes, when the **Rule text** changes underneath it, or when a **Conflicting draft** is created for it.

**Staged edit**: An edited **Rule text** written durably the moment it is typed but not yet active, so it survives the popup closing before the edit is applied.

**Rule match**: A tab URL satisfies at least one configured rule.

**Incognito Auto-Mute**: The preference for keeping all tabs muted across authorized private windows, including newly opened tabs. It defaults to On and applies independently of a **Rule match**.

**Mute All Tabs**: The preference for keeping every accessible tab muted in every window, including private windows and tabs without a URL. It defaults to Off and outranks **Rule match** and **Incognito Auto-Mute** while On. It applies independently of a **Rule match**. An **Exclusion rule** outranks it.

**Effective mute state**: Whether the browser currently mutes a tab.

**Mute ownership**: The browser's attribution of the current mute to the user, Audion, or another extension.

**Displayed URL**: The tab address as shown in the popup, truncated to 50 characters with a trailing ellipsis when shortened. It is a display projection of the tab's address, not a stored or logged value, and the popup shows only this projection, never the untruncated address.

**Rule format help**: The dismissible modal that explains how to write **Rule text**, shown from an info icon beside the editor label.
