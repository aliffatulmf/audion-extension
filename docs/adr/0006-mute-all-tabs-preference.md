# Add a Mute All Tabs preference

Add **Mute All Tabs** as a persisted, default-Off preference that keeps every accessible tab muted in every window, including authorized private windows and tabs without a URL. It sits beside **Incognito Auto-Mute** rather than replacing it: a tab stays muted while any of Mute All Tabs, Incognito Auto-Mute on a private tab, or a **Rule match** applies.

Store the preference in the existing rule document as `muteAll`, with an absent value read as Off so documents written by earlier versions keep their behavior. A change reconciles every accessible tab, while an Incognito Auto-Mute change keeps reconciling only private tabs; the storage callback therefore reports a scope instead of a rule-changed flag.

While On, a manual unmute is reversed in every window, so the only way to unmute part of the browser is to turn the preference Off. That is stronger than ADR 0003 and deliberately so: Mute All Tabs is an explicit request for a silent browser, whereas Incognito Auto-Mute is a default for private windows. Turning it Off releases only mutes that Audio Muter owns and that no rule or Incognito Auto-Mute still requires, matching the existing ownership rule in `desiredMute`.

The switch lives inside the popup's **Advanced** disclosure above Incognito Auto-Mute, so the popup body keeps its compact layout. A tab muted only because of this preference shows no notice: the popup already states the tab's mute state in its own row, so a second line naming the preference repeated the same fact. Notices stay for the states the mute row cannot explain, where a surviving rule or Incognito Auto-Mute holds the mute.
